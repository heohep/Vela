using System;
using System.IO;
using System.Collections.Generic;

internal static class UpdateTests {
    static void Assert(bool value,string message) {
        if(!value)throw new Exception(message);
    }
    static void Reject(Action action) {
        try {action();}catch(InvalidDataException){return;}
        throw new Exception("Invalid update accepted");
    }
    static void Main(string[] args) {
        var index=File.ReadAllText(args[0]);
        var release=Update.Release.Parse(index);
        using(var input=File.OpenRead(args[1])) {
            input.Position=input.Length;
            Assert(release.Matches(input),"valid release");
            Assert(input.Position==0,"stream not rewound");
        }
        var data=File.ReadAllBytes(args[1]);
        data[100]^=1;
        Assert(!release.Matches(new MemoryStream(data)),"corrupt archive");
        Reject(()=>Update.Release.Parse(index.Replace(" "+release.Version.ToString(3)+" "," 9.9.9 ")));
        foreach(string bad in new[]{"Vela/engine/../bad","Vela/Profile/prefs.js","Vela/source/a:b","Vela/engine//a","Vela/engine/..\\escape","Other/engine/foo"})
            Reject(()=>Update.Relative(bad));
        var test=Path.Combine(Path.GetTempPath(),"vela-test-"+Guid.NewGuid().ToString("N"));
        var live=Path.Combine(test,"live");
        var stage=Path.Combine(test,"stage");
        var backup=Path.Combine(test,"backup");
        Directory.CreateDirectory(live);
        Directory.CreateDirectory(stage);
        var files=new List<string>{"A","B","C"};
        try {
            foreach(var name in files)File.WriteAllText(Path.Combine(stage,name),"new");
            foreach(var name in new[]{"A","C"})File.WriteAllText(Path.Combine(live,name),"old");
            bool failed=false;
            using(var locked=File.Open(Path.Combine(live,"C"),FileMode.Open,FileAccess.Read,FileShare.None)) {
                try {Update.ReplaceFiles(live,stage,backup,files,p=>{});}
                catch(IOException){failed=true;}
            }
            Assert(failed && File.ReadAllText(Path.Combine(live,"A"))=="old" &&
                !File.Exists(Path.Combine(live,"B")) && File.ReadAllText(Path.Combine(live,"C"))=="old","rollback");
            Update.ReplaceFiles(live,stage,backup,files,p=>{});
            foreach(var name in files)Assert(File.ReadAllText(Path.Combine(live,name))=="new","commit");
        } finally {Directory.Delete(test,true);}
        Console.WriteLine("Passed signed manifest, ZIP digest, invalid paths, rollback and replacement tests");
    }
}
